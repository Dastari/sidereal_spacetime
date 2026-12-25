/** Small land forms that the light of the sun picks out on flat ground (#240):
 * they bend the normal and cost no triangles. All come from the position on
 * the body, so every level of detail and every seam shows the same ones. Each
 * fades before it is smaller than a few pixels. Slopes are exact, not taken
 * from neighbouring pixels: those would draw every crest as a staircase. */
export type SurfaceRelief = "craters" | "dunes";

type Craters = { perUnit: number; offset: string; share: number };
const CRATERS: Craters[] = [
  { perUnit: 2.7, offset: "0.31,0.77,0.12", share: 0.86 },
  { perUnit: 6.1, offset: "0.64,0.18,0.43", share: 0.72 },
];

export function surfaceRelief(kind: SurfaceRelief, wgsl: boolean) {
  const v = wgsl ? "vec3f" : "vec3",
    vec = wgsl ? "let" : "vec3",
    f = wgsl ? "let" : "float",
    dx = wgsl ? "dpdx" : "dFdx",
    dy = wgsl ? "dpdy" : "dFdy",
    world = wgsl ? "fragmentInputs.vPositionW" : "vPositionW",
    stone = wgsl ? "fragmentInputs.siderealStone" : "siderealStone";
  // A folded field 0..0.5 of `at * a + at.yzx * b` (or .zxy): its value, and
  // per component the side of the fold, which is the sign of its slope.
  const fold = (name: string, value: string) => `
    ${vec} ${name}Side = fract(${value}) - ${v}(0.5);
    ${vec} ${name} = abs(${name}Side);
    ${vec} ${name}Sign = sign(${name}Side);`;

  // One crater in some cells of a lattice through the unit ball, where its
  // middle lies close to the ground. It is cut along the radius, so relief
  // does not change its outline. Flat walls suit the blocks around it.
  const crater = ({ perUnit, offset, share }: Craters, n: number) => `
    ${vec} pitAt${n} = pitDirection * ${perUnit.toFixed(1)} + ${v}(${offset});
    ${vec} pitCell${n} = floor(pitAt${n});
    ${f} pitDice${n} = fract(dot(pitCell${n},pitCell${n}.yzx*${v}(0.36,0.92,0.58) + ${v}(0.49,0.277,0.713)));
    ${vec} pitJitter${n} = fract(pitDice${n} * ${v}(7.31,13.7,23.9)) - ${v}(0.5);
    ${f} pitWide${n} = 0.23 + 0.13 * fract(pitDice${n} * 41.3);
    ${vec} pitAway${n} = fract(pitAt${n}) - ${v}(0.5) - pitJitter${n} * 0.18;
    ${f} pitDeep${n} = dot(pitAway${n},pitDirection);
    ${vec} pitTo${n} = pitAway${n} - pitDirection * pitDeep${n};
    ${vec} pitFrom${n} = abs(pitTo${n});
    ${f} pitMost${n} = max(pitFrom${n}.x,max(pitFrom${n}.y,pitFrom${n}.z));
    ${f} pitSum${n} = 0.6 * (pitFrom${n}.x + pitFrom${n}.y + pitFrom${n}.z);
    ${f} pitOut${n} = max(pitMost${n},pitSum${n}) / pitWide${n};
    ${vec} pitWay${n} = sign(pitTo${n}) * mix(step(${v}(pitMost${n}),pitFrom${n}),${v}(0.6),step(pitMost${n},pitSum${n}));
    ${f} pitThere${n} = step(${(1 - share).toFixed(2)},fract(pitDice${n} * 31.7)) *
      (1.0 - smoothstep(0.2,0.3,abs(pitDeep${n}))) *
      (1.0 - smoothstep(0.06,0.14,length(fwidth(pitAt${n}))));
    ${f} pitFloor${n} = (1.0 - smoothstep(0.52,0.78,pitOut${n})) * pitThere${n};
    ${f} pitRim${n} = smoothstep(0.7,0.84,pitOut${n}) * (1.0 - smoothstep(0.88,1.04,pitOut${n})) * pitThere${n};
    ${f} pitUp${n} = clamp((pitOut${n} - 0.36) * 2.08,0.0,1.0);
    ${f} pitDown${n} = clamp((pitOut${n} - 0.84) * 2.8,0.0,1.0);
    ${vec} pitSlope${n} = pitWay${n} * (pitThere${n} * (7.0 * pitUp${n} * (1.0 - pitUp${n}) - 4.2 * pitDown${n} * (1.0 - pitDown${n})));
  `;
  // Long swells with a slow windward side and a steep lee. Their crests bend,
  // split and end where the wind fails.
  const dune = (
    perUnit: number,
    n: number,
    axis: string,
    [a, b, c]: number[],
  ) => `
    ${fold(`duneBend${n}`, `landAt * ${v}(${a},${b},${c}) + landAt.yzx * 0.93`)}
    ${f} duneAt${n} = dot(landAt,${v}(${axis})) * ${perUnit.toFixed(1)}
      + 2.7 * duneBend${n}.x - 2.1 * duneBend${n}.y
      + 0.7 * duneWind.x + 0.5 * duneWind.y;
    ${vec} duneWay${n} = ${v}(${axis}) * ${perUnit.toFixed(1)}
      + 2.7 * duneBend${n}Sign.x * ${v}(${a},0.93,0.0)
      - 2.1 * duneBend${n}Sign.y * ${v}(0.0,${b},0.93) + duneTurn;
    ${f} dunePhase${n} = fract(duneAt${n});
    ${f} duneUp${n} = clamp(dunePhase${n} / 0.7,0.0,1.0);
    ${f} duneDown${n} = clamp((dunePhase${n} - 0.7) / 0.3,0.0,1.0);
    ${f} duneSlope${n} = smoothstep(0.0,0.7,dunePhase${n}) * (1.0 - smoothstep(0.7,1.0,dunePhase${n}));
    ${f} duneFade${n} = smoothstep(0.1,0.5,duneBend${n}.z + 0.35 * duneWind.z) *
      (1.0 - smoothstep(0.09,0.26,fwidth(landAt.x + landAt.y + landAt.z) * ${perUnit.toFixed(1)}));
    ${vec} duneTilt${n} = duneWay${n} * (duneFade${n} * ${(0.17 / perUnit).toFixed(4)} *
      (8.6 * duneUp${n} * (1.0 - duneUp${n}) - 20.0 * duneDown${n} * (1.0 - duneDown${n})));
  `;
  // Broken cuts through hard ground: narrow, deep and never a closed net.
  const gully = `
    ${fold("gullyA", `landAt.yzx * ${v}(1.9,2.3,2.1) + landAt * 0.77 + ${v}(0.1,0.47,0.25)`)}
    ${fold("gullyB", `landAt * ${v}(3.1,2.7,3.6) + gullyA.zxy * 0.9`)}
    ${f} gullyAt = dot(gullyA,${v}(1.0,-0.63,0.35)) + 0.23 * dot(gullyB,${v}(0.8,-0.5,0.7)) - 0.2;
    ${f} gullyPixel = fwidth(landAt.x + landAt.y + landAt.z);
    ${f} gullyThere = smoothstep(0.12,0.34,gullyB.y + gullyA.z * 0.4) *
      (1.0 - smoothstep(0.008,0.024,gullyPixel));
    ${f} gullyCut = (1.0 - smoothstep(0.012,0.042 + gullyPixel,abs(gullyAt))) * gullyThere;
    ${f} gullyWall = clamp(abs(gullyAt) * 24.0,0.0,1.0);
    ${vec} gullyTilt = (${v}(0.77,1.9,0.0) * gullyASign.x - 0.63 * ${v}(0.0,0.77,2.3) * gullyASign.y
      + 0.35 * ${v}(2.1,0.0,0.77) * gullyASign.z) * (2.2 * sign(gullyAt) * gullyWall * (1.0 - gullyWall) * gullyThere);
  `;
  const forms = {
    craters: {
      code: `${vec} pitDirection = normalize(landAt);${CRATERS.map(crater).join("")}`,
      tilt: CRATERS.map((_, n) => `pitSlope${n}`).join(" + "),
    },
    dunes: {
      code: `${fold("duneWind", `landAt * ${v}(6.1,7.3,5.7) + landAt.zxy * 2.1`)}
        ${vec} duneTurn = 0.7 * duneWindSign.x * ${v}(6.1,0.0,2.1) + 0.5 * duneWindSign.y * ${v}(2.1,7.3,0.0);
        ${dune(5.3, 0, "0.31,0.86,-0.4", [1.13, 0.87, 1.31])}
        ${dune(14.7, 1, "-0.16,0.93,0.33", [2.3, 2.9, 2.01])}${gully}`,
      tilt: "duneTilt0 + duneTilt1 + gullyTilt",
    },
  }[kind];
  // The pixel's own position turns the slope into the world, along the plane
  // of the face. Faces seen edge-on and walls keep the authored normal.
  return `
    ${vec} landAt = ${stone}.xyz;
    ${forms.code}
    ${vec} landTilt = ${forms.tilt};
    ${vec} landAtX = ${dx}(landAt);
    ${vec} landAtY = ${dy}(landAt);
    ${vec} landEast = ${dx}(${world});
    ${vec} landNorth = ${dy}(${world});
    ${f} landScale = length(landEast) / max(0.0000001,length(landAtX));
    ${vec} landU = cross(landNorth,normalW);
    ${vec} landV = cross(normalW,landEast);
    ${f} landArea = dot(landEast,landU);
    ${f} landFlat = smoothstep(0.72,0.93,${stone}.w) * smoothstep(0.06,0.3,abs(dot(normalW,viewDirectionW)));
    ${vec} landSlope = (dot(landTilt,landAtX) * landU + dot(landTilt,landAtY) * landV) * (landScale * sign(landArea) * landFlat);
    normalW = normalize(max(abs(landArea),0.0000000001) * normalW - landSlope);
  `;
}
