/** The light of the lamps in both shader languages. One text: only types and names differ. */
import { MOST_LAMPS, MOST_WALLED, WALL_RAYS } from "./choose";
import { DEPTH_STEPS, MAX_RAYS } from "./shadows";

/** `lampsAt`: place, reach. `lampsWay`: direction, cosine of the outer angle. `lampsLight`: colour times
 * strength, cosine of the inner angle. `lampsHalo`: radius of the glow in metres, how far it stands before
 * the glass, how small it gets as a share of the way to the camera, 1 for the lamp of a person.
 * `lampsCount`: lamp count, samples across a beam, unused, time. `lampsSpan`: half widths at one metre.
 * `lampsDepth`: entry and exit of the first body, four packed pairs per vector.
 * `lampsFog`: colour, density. `lampsPlace`: from the picture to the system, for clouds that stay put, and
 * how many of the first lamps know the walls round them. `lampsWall`: metres to these, four in one. */
export const LAMP_FIELDS = [
  ["lampsCount"],
  ["lampsFog"],
  ["lampsPlace"],
  ["lampsAt", MOST_LAMPS],
  ["lampsWay", MOST_LAMPS],
  ["lampsLight", MOST_LAMPS],
  ["lampsHalo", MOST_LAMPS],
  ["lampsWall", (MOST_WALLED * WALL_RAYS) / 4],
  ["lampsSpan", MOST_LAMPS / 4],
  ["lampsDepth", (MOST_LAMPS * MAX_RAYS) / 4],
] as const;

/** At this share of its reach half of the light is left; farther out it falls with the square of the way. */
const HALF = 0.3;
/** Lamps shine along the plane and one looks from above: what lies flat is lit as if from a little higher. */
const LIFT = 0.9;
/** All lamps together light a surface so many times its own paint at most, */
const MOST_LIGHT = 1.7;
/** in thick fog dark paint so much more, or a rock would be lost behind the cones, */
const MORE_IN_FOG = 1.8;
/** and never to more than this: a white hull keeps its panels and its colours. */
const BELOW_WHITE = 0.93;
/** The hull round a lamp gets this share of its light; from these metres on all of it. */
const NEAR = 0.25,
  NEAR_M = 14;

// The light count and scene data are uniforms. Only the language changes the text.
const sources = new Map<boolean, string>();
export function lampShader(gpu: boolean) {
  let source = sources.get(gpu);
  if (source === undefined) {
    source = buildLampShader(gpu);
    sources.set(gpu, source);
  }
  return source;
}

function buildLampShader(gpu: boolean) {
  const f = gpu ? "f32" : "float",
    v3 = gpu ? "vec3f" : "vec3",
    v4 = gpu ? "vec4f" : "vec4",
    u = gpu ? "scene." : "",
    int = gpu ? "i32" : "int";
  /** A value, a number that changes, a function and a loop. */
  const set = (type: string, name: string, to: string) =>
      gpu ? `let ${name}: ${type} = ${to};` : `${type} ${name} = ${to};`,
    keep = (type: string, name: string, to: string) =>
      gpu ? `var ${name}: ${type} = ${to};` : `${type} ${name} = ${to};`,
    fn = (
      type: string,
      name: string,
      args: [string, string][],
      body: string,
    ) =>
      gpu
        ? `fn ${name}(${args.map(([t, n]) => `${n}: ${t}`).join(", ")}) -> ${type} {${body}}`
        : `${type} ${name}(${args.map(([t, n]) => `${t} ${n}`).join(", ")}) {${body}}`,
    each = (name: string, most: number, count: string, body: string) =>
      `for (${gpu ? `var ${name}: i32` : `int ${name}`} = 0; ${name} < ${most}; ${name}++) { if (${name} >= ${int}(${count})) { break; } ${body} }`;
  return `
${fn(
  f,
  "lampFree",
  [
    [int, "lamp"],
    [f, "top"],
    [v3, "way"],
    [f, "far"],
  ],
  `
  // Indoors only the walls count: the hull round them would stop all light.
  if (lamp < ${int}(${u}lampsPlace.w)) {
    ${set(v3, "mid", `${u}lampsWay[lamp].xyz`)}
    ${set(f, "aside", `${gpu ? "atan2" : "atan"}(mid.x * way.z - mid.z * way.x, dot(mid.xz, way.xz)) / acos(${u}lampsWay[lamp].w)`)}
    ${set(f, "ray", `clamp((aside + 1.0) * ${((WALL_RAYS - 1) / 2).toFixed(1)}, 0.0, ${(WALL_RAYS - 1).toFixed(1)})`)}
    ${set(int, "one", `${int}(ray)`)}
    ${set(int, "two", `min(one + 1, ${WALL_RAYS - 1})`)}
    ${set(f, "left", `${u}lampsWall[lamp * ${WALL_RAYS / 4} + one / 4][one % 4]`)}
    ${set(f, "right", `${u}lampsWall[lamp * ${WALL_RAYS / 4} + two / 4][two % 4]`)}
    ${set(f, "wall", "mix(left, right, fract(ray))")}
    return 1.0 - smoothstep(wall + 0.15, wall + 0.45, far * length(way.xz));
  }
  // Filter visibility, never metres: the empty side of a grazing ray
  // must not drag the near edge of a rock into the distance.
  ${set(v3, "axis", `${u}lampsWay[lamp].xyz`)}
  ${set(f, "front", "dot(axis.xz, way.xz)")}
  ${set(f, "span", `${u}lampsSpan[lamp / 4][lamp % 4]`)}
  ${set(f, "across", "(axis.x * way.z - axis.z * way.x) / max(0.0001, front * span)")}
  ${set(f, "rays", `${u}lampsCount.y`)}
  ${set(f, "pos", "clamp((across + 1.0) * 0.5 * rays - 0.5, 0.0, rays - 1.0)")}
  ${set(f, "metres", "front * far")}
  ${set(f, "unitM", `(${u}lampsAt[lamp].w + 1.0) / ${(DEPTH_STEPS - 1).toFixed(1)}`)}
  ${set(int, "baseRay", `lamp * ${int}(rays)`)}
  // A raised, upward-facing surface sees the lamp farther across the
  // first body. Its own normal determines how much light it reflects.
  if (top >= 0.0) {
    ${set(int, "j", `baseRay + ${int}(pos)`)}
    ${set(int, "kNext", `min(j + 1, baseRay + ${int}(rays) - 1)`)}
    ${set(f, "a", `${u}lampsDepth[j / 4][j % 4]`)}
    ${set(f, "b", `${u}lampsDepth[kNext / 4][kNext % 4]`)}
    ${set(f, "nearA", "floor(a) * unitM")}
    ${set(f, "nearB", "floor(b) * unitM")}
    ${set(f, "t", "fract(pos)")}
    ${set(f, "litTo", "mix(0.25, 0.60, top)")}
    ${set(f, "farA", `fract(a) * ${DEPTH_STEPS.toFixed(1)} * unitM`)}
    ${set(f, "farB", `fract(b) * ${DEPTH_STEPS.toFixed(1)} * unitM`)}
    ${set(f, "throughA", "(metres - nearA) / max(0.2, farA - nearA)")}
    ${set(f, "throughB", "(metres - nearB) / max(0.2, farB - nearB)")}
    return 1.0 - mix(smoothstep(litTo, 1.0, throughA), smoothstep(litTo, 1.0, throughB), t);
  }
  // In fog a fixed angular filter widens in metres with distance.
  // Include the contact itself, where the three fan layers otherwise
  // show separate steps. Read four neighbouring rays at once.
  ${set(f, "radius", "clamp(0.025 * rays / span, 3.0, 24.0)")}
  ${set(int, "start", `${int}(max(0.0, pos - radius)) / 4`)}
  ${set(int, "last", `${int}(min(rays - 1.0, pos + radius)) / 4`)}
  ${keep(f, "weight", "0.0")}
  ${keep(f, "shadow", "0.0")}
  for (${gpu ? "var k: i32" : "int k"} = start; k <= last; k++) {
    ${set(v4, "delta", `(${v4}(${f}(k * 4) - pos) + ${v4}(0.0, 1.0, 2.0, 3.0)) / radius`)}
    ${set(v4, "bell", `max(${v4}(0.0), ${v4}(1.0) - delta * delta)`)}
    ${set(v4, "w", "bell * bell")}
    ${set(v4, "pair", `${u}lampsDepth[baseRay / 4 + k]`)}
    ${set(v4, "entry", `floor(pair) * unitM`)}
    ${set(v4, "exitM", `fract(pair) * ${DEPTH_STEPS.toFixed(1)} * unitM`)}
    // Taper into the solid to hide steps in a cut rim. A thin part
    // needs a shorter transition so the beam stays out of its wake.
    ${set(v4, "contact", `clamp((exitM - entry) * 0.32, ${v4}(0.12), ${v4}(2.8))`)}
    ${set(v4, "blocked", `smoothstep(${v4}(-0.35), contact, ${v4}(metres) - entry)`)}
    weight = weight + dot(w, ${v4}(1.0));
    shadow = shadow + dot(w, blocked);
  }
  return clamp(1.0 - shadow / weight, 0.0, 1.0);`,
)}
${fn(
  f,
  "lampFall",
  [
    [f, "far"],
    [f, "reach"],
  ],
  `
  ${set(f, "q", "far / reach")}
  ${set(f, "end", "clamp(1.0 - q * q * q * q, 0.0, 1.0)")}
  return end * end / (1.0 + q * q / ${(HALF * HALF).toFixed(4)});`,
)}
${fn(
  v3,
  "lampLight",
  [
    [v3, "at"],
    [v3, "normal"],
    [v3, "eye"],
    [v3, "paint"],
    [f, "gloss"],
    [v3, "before"],
  ],
  `
  ${keep(v3, "sum", `${v3}(0.0)`)}
  ${keep(v3, "gleam", `${v3}(0.0)`)}
  ${keep(f, "flood", "0.0")}
  ${each(
    "i",
    MOST_LAMPS,
    `${u}lampsCount.x`,
    `
    ${set(v3, "to", `at - ${u}lampsAt[i].xyz`)}
    ${set(f, "far", "max(length(to), 0.05)")}
    if (far < ${u}lampsAt[i].w) {
      ${set(v3, "way", "to / far")}
      ${set(f, "cone", `smoothstep(${u}lampsWay[i].w, ${u}lampsLight[i].w, dot(way, ${u}lampsWay[i].xyz))`)}
      ${set(v3, "back", `normalize(${v3}(0.0, ${LIFT}, 0.0) - way)`)}
      ${set(f, "face", "max(0.0, dot(normal, back))")}
      ${set(f, "bare", `cone * lampFall(far, ${u}lampsAt[i].w) * mix(${NEAR}, 1.0, smoothstep(0.14, 1.0, far / (${NEAR_M.toFixed(1)} * min(1.0, ${u}lampsAt[i].w / 60.0))))`)}
      // What stands in the way is asked only where light would be seen: that is the dear part.
      if (bare * face * ${u}lampsLight[i].x > 0.004) {
        ${set(f, "top", "clamp(0.6 * normal.y + 0.4 * smoothstep(-2.0, 2.0, to.y), 0.0, 1.0)")}
        ${set(f, "amount", `bare * lampFree(i, top, way, far)`)}
        ${set(f, "shine", "pow(max(0.0, dot(normal, normalize(back + eye))), 36.0) * gloss")}
        ${set(v3, "light", `${u}lampsLight[i].xyz * amount`)}
        sum = sum + light * face;
        // The lamps of people are so near that their shine would be a white spot.
        gleam = gleam + light * shine * mix(0.1 / (1.0 + light.x * shine), 1.0, 1.0 - ${u}lampsHalo[i].w);
        flood = flood + max(light.x, max(light.y, light.z));
      }
    }`,
  )}
  // How a face stands to the light does not count for the limit, so a rock keeps its form. Dark lines stay
  // darker than the panels between them, and nothing turns white or changes its hue.
  ${set(f, "most", `${MOST_LIGHT} + ${MORE_IN_FOG} * ${u}lampsFog.w * (1.0 - smoothstep(0.2, 0.7, max(paint.x, max(paint.y, paint.z))))`)}
  ${set(v3, "add", `sum * paint / (1.0 + flood / most) + gleam / (${v3}(1.0) + gleam)`)}
  ${set(f, "more", "max(add.x, max(add.y, add.z))")}
  if (more < 0.0005) { return before; }
  ${set(f, "room", `max(0.02, ${BELOW_WHITE} - max(before.x, max(before.y, before.z)))`)}
  return before + add * (room * (1.0 - exp(-more / room)) / more);`,
)}`;
}

/** The light in the fog at one point of a fan, and the halo round the glass of a lamp. */
export function lampHaze(gpu: boolean) {
  const v3 = gpu ? "vec3f" : "vec3",
    f = gpu ? "f32" : "float",
    u = gpu ? "scene." : "",
    set = (type: string, name: string, to: string) =>
      gpu ? `let ${name}: ${type} = ${to};` : `${type} ${name} = ${to};`,
    fn = (
      type: string,
      name: string,
      args: [string, string][],
      body: string,
    ) =>
      gpu
        ? `fn ${name}(${args.map(([t, n]) => `${n}: ${t}`).join(", ")}) -> ${type} {${body}}`
        : `${type} ${name}(${args.map(([t, n]) => `${t} ${n}`).join(", ")}) {${body}}`;
  return `
${fn(f, "hazeDot", [[v3, "p"]], ` return fract(sin(dot(p, ${v3}(12.9898, 78.233, 37.719))) * 43758.5453);`)}
${fn(
  f,
  "hazeCloud",
  [[v3, "p"]],
  `
  ${set(v3, "c", "floor(p)")}
  ${set(v3, "w", "fract(p)")}
  ${set(v3, "s", "w * w * (3.0 - 2.0 * w)")}
  ${set(f, "a", `mix(hazeDot(c), hazeDot(c + ${v3}(1.0, 0.0, 0.0)), s.x)`)}
  ${set(f, "b", `mix(hazeDot(c + ${v3}(0.0, 0.0, 1.0)), hazeDot(c + ${v3}(1.0, 0.0, 1.0)), s.x)`)}
  return mix(a, b, s.z);`,
)}
${fn(
  v3,
  "lampHaze",
  [
    [gpu ? "i32" : "int", "i"],
    [v3, "at"],
  ],
  `
  ${set(v3, "place", `at + ${u}lampsPlace.xyz`)}
  ${set(v3, "to", `at - ${u}lampsAt[i].xyz`)}
  ${set(f, "far", "max(length(to), 0.05)")}
  ${set(v3, "way", "to / far")}
  ${set(f, "middle", `dot(way, ${u}lampsWay[i].xyz)`)}
  ${set(f, "edge", `smoothstep(${u}lampsWay[i].w, mix(1.0, ${u}lampsLight[i].w, 0.8), middle)`)}
  if (far > ${u}lampsAt[i].w || edge <= 0.0) { return ${v3}(0.0); }
  ${set(f, "time", `${u}lampsCount.w`)}
  ${set(f, "fog", `${u}lampsFog.w`)}
  ${set(f, "bare", `edge * edge * lampFall(far, ${u}lampsAt[i].w)`)}
  // The cone of a person's lamp begins so faintly that the gun before it stays visible.
  ${set(f, "dust", `(0.045 * exp(-far * 0.08) + 0.3 * min(1.0, ${u}lampsAt[i].w / 60.0) * exp(-far * 1.1)) * mix(1.0, smoothstep(0.0, 0.7, far), ${u}lampsHalo[i].w)`)}
  // Neither clouds nor shadows are worked out where nothing would be seen.
  if (bare * (dust + 0.1 * fog) * ${u}lampsLight[i].x < 0.0015) { return ${v3}(0.0); }
  ${gpu ? "var cloud: f32" : "float cloud"} = 0.0;
  if (fog > 0.0) {
    cloud = 0.6 * hazeCloud(${v3}(place.x * 0.09 + time * 0.05, 3.0, place.z * 0.09 - time * 0.03)) + 0.4 * hazeCloud(${v3}(place.x * 0.31 - time * 0.09, 7.0, place.z * 0.31 + time * 0.06));
  }
  // Dust shines close to the lamp even in clear space; the start of the cone is bright.
  ${set(f, "amount", `bare * (dust + 0.1 * fog * mix(0.35, 1.0, cloud)) * lampFree(i, -1.0, way, far)`)}
  // Near the lamp it has the colour of the lamp, farther out more and more that of the fog.
  ${set(v3, "light", `${u}lampsLight[i].xyz * mix(${v3}(1.0), ${u}lampsFog.xyz * 1.6, (0.3 + 0.6 * smoothstep(0.0, 70.0, far)) * fog) * amount`)}
  // In fog all cones of a place count together, so there is a ceiling where they cross.
  ${gpu ? "var whole: vec3f" : "vec3 whole"} = light * mix(0.9, 0.3, fog);
  if (fog > 0.0) {
    ${gpu ? "var crowd: f32" : "float crowd"} = 0.0;
    for (${gpu ? "var k: i32" : "int k"} = 0; k < ${MOST_LAMPS}; k++) {
      if (k >= ${gpu ? "i32" : "int"}(${u}lampsCount.x)) { break; }
      ${set(v3, "gap", `at - ${u}lampsAt[k].xyz`)}
      ${set(f, "off", "max(length(gap), 0.05)")}
      ${set(f, "beam", `smoothstep(${u}lampsWay[k].w, mix(1.0, ${u}lampsLight[k].w, 0.8), dot(gap / off, ${u}lampsWay[k].xyz))`)}
      crowd = crowd + ${u}lampsLight[k].x * beam * beam * lampFall(off, ${u}lampsAt[k].w) * step(off, ${u}lampsAt[k].w);
    }
    whole = whole + ${v3}(crowd * 0.16 * fog);
  }
  // Never burnt out to white close to the lamp.
  return light / (${v3}(1.0) + whole);`,
)}
${fn(
  v3,
  "lampHalo",
  [
    [gpu ? "i32" : "int", "i"],
    [f, "off"],
  ],
  `
  // Round the glass: a small white middle and a soft ring, however strong the lamp is.
  ${set(f, "near", "max(0.0, 1.0 - off)")}
  // The glass of a person's lamp shines also where its light is weak.
  ${set(v3, "light", `${u}lampsLight[i].xyz * (1.0 + 9.0 * ${u}lampsHalo[i].w)`)}
  return light / (${v3}(1.5) + light) * (near * near * near * 0.55 + smoothstep(0.75, 0.95, near) * 0.8);`,
)}`;
}
