/** Small land forms that the light of the sun picks out on flat ground (#240):
 * they bend the normal and cost no triangles. All come from the position on
 * the body, so every level of detail and every seam shows the same ones. Each
 * fades before it is smaller than a few pixels. */
export type SurfaceRelief = "craters" | "dunes" | "flows";

type Craters = { perUnit: number; offset: string; share: number };
const CRATERS: Craters[] = [
  { perUnit: 3.1, offset: "0.31,0.77,0.12", share: 0.62 },
  { perUnit: 7.3, offset: "0.64,0.18,0.43", share: 0.5 },
];

export function surfaceRelief(kind: SurfaceRelief, wgsl: boolean) {
  const v = wgsl ? "vec3f" : "vec3",
    vec = wgsl ? "let" : "vec3",
    f = wgsl ? "let" : "float",
    dx = wgsl ? "dpdx" : "dFdx",
    dy = wgsl ? "dpdy" : "dFdy",
    world = wgsl ? "fragmentInputs.vPositionW" : "vPositionW",
    stone = wgsl ? "fragmentInputs.siderealStone" : "siderealStone",
    fold = (value: string) => `abs(fract(${value}) - ${v}(0.5))`;

  // One crater in some cells of a lattice through the ball. The surface cuts
  // it higher or lower, so the holes differ in width without a second hash.
  const crater = ({ perUnit, offset, share }: Craters, n: number) => `
    ${vec} pitAt${n} = landAt * ${perUnit.toFixed(1)} + ${v}(${offset});
    ${vec} pitCell${n} = floor(pitAt${n});
    ${f} pitDice${n} = fract(dot(pitCell${n},pitCell${n}.yzx*${v}(0.36,0.92,0.58) + ${v}(0.49,0.277,0.713)));
    ${vec} pitJitter${n} = fract(pitDice${n} * ${v}(7.31,13.7,23.9)) - ${v}(0.5);
    ${f} pitWide${n} = 0.2 + 0.1 * fract(pitDice${n} * 41.3);
    ${vec} pitFrom${n} = abs(fract(pitAt${n}) - ${v}(0.5) - pitJitter${n} * 0.28);
    ${f} pitOut${n} = max(max(pitFrom${n}.x,max(pitFrom${n}.y,pitFrom${n}.z)),
      0.6 * (pitFrom${n}.x + pitFrom${n}.y + pitFrom${n}.z)) / pitWide${n};
    ${f} pitThere${n} = step(${(1 - share).toFixed(2)},fract(pitDice${n} * 31.7)) *
      (1.0 - smoothstep(0.045,0.11,length(fwidth(pitAt${n}))));
    ${f} pitFloor${n} = (1.0 - smoothstep(0.5,0.82,pitOut${n})) * pitThere${n};
    ${f} pitRim${n} = smoothstep(0.7,0.86,pitOut${n}) * (1.0 - smoothstep(0.88,1.0,pitOut${n})) * pitThere${n};
    ${f} pitRise${n} = (pitRim${n} * 0.34 - pitFloor${n} * 0.4) * pitWide${n} / ${perUnit.toFixed(1)};
  `;
  // Long swells with a slow windward side and a steep lee. Their crests bend,
  // split and end where the wind fails.
  const dune = (perUnit: number, n: number, axis: string, bend: string) => `
    ${vec} duneBend${n} = ${fold(`landAt * ${v}(${bend}) + landAt.yzx * 0.93`)};
    ${f} duneAt${n} = dot(landAt,${v}(${axis})) * ${perUnit.toFixed(1)}
      + 2.7 * duneBend${n}.x - 2.1 * duneBend${n}.y
      + 0.7 * duneWind.x + 0.5 * duneWind.y;
    ${f} dunePhase${n} = fract(duneAt${n});
    ${f} duneSlope${n} = smoothstep(0.0,0.74,dunePhase${n}) * (1.0 - smoothstep(0.74,1.0,dunePhase${n}));
    ${f} duneFade${n} = smoothstep(0.1,0.5,duneBend${n}.z + 0.35 * duneWind.z) *
      (1.0 - smoothstep(0.09,0.26,fwidth(duneAt${n})));
    ${f} duneRise${n} = duneSlope${n} * duneFade${n} * ${(0.17 / perUnit).toFixed(4)};
  `;
  // Broken cuts through hard ground: narrow, deep and never a closed net.
  const gully = `
    ${vec} gullyA = ${fold(`landAt.yzx * ${v}(1.9,2.3,2.1) + landAt * 0.77 + ${v}(0.1,0.47,0.25)`)};
    ${vec} gullyB = ${fold(`landAt * ${v}(3.1,2.7,3.6) + gullyA.zxy * 0.9`)};
    ${f} gullyAt = dot(gullyA,${v}(1.0,-0.63,0.35)) + 0.23 * dot(gullyB,${v}(0.8,-0.5,0.7)) - 0.2;
    ${f} gullyThere = smoothstep(0.12,0.34,gullyB.y + gullyA.z * 0.4) *
      (1.0 - smoothstep(0.012,0.034,fwidth(gullyAt)));
    ${f} gullyCut = (1.0 - smoothstep(0.012,0.042,abs(gullyAt))) * gullyThere;
  `;
  const forms = {
    craters: {
      code: CRATERS.map(crater).join(""),
      rise: CRATERS.map((_, n) => `pitRise${n}`).join(" + "),
    },
    dunes: {
      code: `${vec} duneWind = ${fold(`landAt * ${v}(6.1,7.3,5.7) + landAt.zxy * 2.1`)};
        ${dune(5.3, 0, "0.31,0.86,-0.4", "1.13,0.87,1.31")}
        ${dune(14.7, 1, "-0.16,0.93,0.33", "2.3,2.9,2.0")}${gully}`,
      rise: "duneRise0 + duneRise1 - gullyCut * 0.022",
    },
    flows: {
      code: gully + crater(CRATERS[1], 1),
      rise: "pitRise1 - gullyCut * 0.018",
    },
  }[kind];
  // The slope of the height in the plane of the face, from its change across
  // one pixel. Faces seen edge-on and walls keep the authored normal.
  return `
    ${vec} landAt = ${stone}.xyz;
    ${forms.code}
    ${f} landRise = ${forms.rise};
    ${vec} landEast = ${dx}(${world});
    ${vec} landNorth = ${dy}(${world});
    ${f} landScale = length(landEast) / max(0.0000001,length(${dx}(landAt)));
    ${vec} landU = cross(landNorth,normalW);
    ${vec} landV = cross(normalW,landEast);
    ${f} landArea = dot(landEast,landU);
    ${f} landFlat = smoothstep(0.72,0.93,${stone}.w) * smoothstep(0.06,0.3,abs(dot(normalW,viewDirectionW)));
    ${vec} landSlope = (${dx}(landRise) * landU + ${dy}(landRise) * landV) * (landScale * sign(landArea) * landFlat);
    normalW = normalize(max(abs(landArea),0.0000000001) * normalW - landSlope);
  `;
}
