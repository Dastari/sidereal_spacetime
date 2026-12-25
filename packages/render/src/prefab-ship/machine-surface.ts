/**
 * The three grain pictures that every machine shares (512 x 512, four bytes a
 * point: paint, shade/roughness/metal, normal/height), drawn here from the same
 * seed and the same arithmetic as `scripts/art_library/orbital_finish.py`. As a
 * file they are 1 MB of noise that nothing can pack, the biggest one before a
 * ship's first picture. The caller compares the hash with that of the file, so
 * a change of the Python drawing needs the same change here.
 */
const SIZE = 512,
  CELLS = SIZE * SIZE;

/** Numbers of numpy's `default_rng(71011).normal()`: PCG64 with the ziggurat of 256 steps. */
function normals(count: number) {
  // The state after the seed, its step and the factor, in 16 bits, lowest first.
  const words = (hex: string) =>
    Array.from({ length: 8 }, (_, i) =>
      parseInt(hex.slice(28 - 4 * i, 32 - 4 * i), 16),
    );
  const s = words("c42682cc7923468af189818f9613c231"),
    add = words("554baeef34140e062e2ad197fc62d43d"),
    by = words("2360ed051fc65da44385df649fccf645"),
    t = new Float64Array(8);
  let high = 0,
    low = 0;
  /** The next 64 random bits, in two halves. */
  const next = () => {
    let carry = 0;
    for (let i = 0; i < 8; i++) {
      let sum = carry + add[i];
      for (let k = 0; k <= i; k++) sum += s[k] * by[i - k];
      t[i] = sum % 65536;
      carry = Math.floor(sum / 65536);
    }
    for (let i = 0; i < 8; i++) s[i] = t[i];
    const a = ((s[7] << 16) | s[6]) ^ ((s[3] << 16) | s[2]),
      b = ((s[5] << 16) | s[4]) ^ ((s[1] << 16) | s[0]),
      turn = s[7] >>> 10,
      n = turn & 31,
      [h, l] = turn & 32 ? [b, a] : [a, b];
    high = (n ? (h >>> n) | (l << (32 - n)) : h) >>> 0;
    low = (n ? (l >>> n) | (h << (32 - n)) : l) >>> 0;
  };
  const fraction = () => {
    next();
    return ((high >>> 5) * 67108864 + (low >>> 6)) / 9007199254740992;
  };
  const edge = 3.6541528853610088,
    area = 0.00492867323399,
    whole = 4503599627370496,
    wide = new Float64Array(256),
    sure = new Float64Array(256),
    tall = new Float64Array(256),
    bell = (x: number) => Math.exp(-0.5 * x * x);
  let x = edge,
    before = edge;
  const q = area / bell(edge);
  sure[0] = Math.floor((edge / q) * whole);
  wide[0] = q / whole;
  wide[255] = edge / whole;
  tall[0] = 1;
  tall[255] = bell(edge);
  for (let i = 254; i >= 1; i--) {
    x = Math.sqrt(-2 * Math.log(area / x + bell(x)));
    sure[i + 1] = Math.floor((x / before) * whole);
    before = x;
    tall[i] = bell(x);
    wide[i] = x / whole;
  }
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++)
    for (;;) {
      next();
      const step = low & 255,
        minus = (low >>> 8) & 1,
        // Bits 9 to 60 of the 64.
        size =
          ((high >>> 9) & 0xfffff) * 4294967296 +
          (((low >>> 9) | (high << 23)) >>> 0);
      let value = size * wide[step];
      if (minus) value = -value;
      if (size < sure[step]) {
        out[i] = value;
        break;
      }
      if (step) {
        if (
          (tall[step - 1] - tall[step]) * fraction() + tall[step] <
          bell(value)
        ) {
          out[i] = value;
          break;
        }
        continue;
      }
      let far, y;
      do {
        far = -Math.log1p(-fraction()) / edge;
        y = -Math.log1p(-fraction());
      } while (y + y <= far * far);
      out[i] = Math.floor(size / 256) % 2 ? -(edge + far) : edge + far;
      break;
    }
  return out;
}

const clip = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0 to 1 as a byte, halves to the even side. */
const byte = (x: number) => {
  const v = clip(x) * 255,
    n = Math.round(v);
  return n - v === 0.5 && n % 2 ? n - 1 : n;
};
/** Distance to a plate with cut corners around the middle `cx`, `cy` of a cell. */
const octagon = (
  u: number,
  v: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  cut: number,
) => {
  const a = Math.abs(u - cx) - w,
    b = Math.abs(v - cy) - h;
  return Math.max(a, b, (a + b + cut) * 0.7071);
};

export function drawMachineSurface(): Uint8Array {
  const grids = [8, 16, 32, 64].map((scale) => [scale, SIZE / scale + 1]),
    random = normals(CELLS + grids.reduce((n, [, side]) => n + side * side, 0)),
    wash = new Float64Array(CELLS),
    height = new Float64Array(CELLS),
    out = new Uint8Array(CELLS * 12);
  let from = CELLS;
  for (const [scale, side] of grids) {
    for (let i = 0; i < CELLS; i++) {
      const x = i % SIZE,
        y = (i - x) / SIZE,
        at = from + Math.floor(y / scale) * side + Math.floor(x / scale),
        p = (y % scale) / scale,
        q = (x % scale) / scale;
      wash[i] +=
        (1 - p) * ((1 - q) * random[at] + q * random[at + 1]) +
        p * ((1 - q) * random[at + side] + q * random[at + side + 1]);
    }
    from += side * side;
  }
  for (let i = 0; i < CELLS; i++) {
    const x = i % SIZE,
      y = (i - x) / SIZE,
      cell = Math.floor(x / 128) + 4 * Math.floor(y / 128),
      u = x % 128,
      v = y % 128,
      dust = random[i],
      access = cell % 3 === 1,
      liner = cell === 11 || cell === 15,
      port = octagon(u, v, 64, 66, 39, 30, 8);
    // Cut corners, sunken covers, vent slats and tool sockets.
    let seam = Math.abs(octagon(u, v, 63.5, 63.5, 52, 52, 9));
    if (access) seam = Math.min(seam, Math.abs(port));
    if (cell % 5 === 3) seam = Math.min(seam, Math.abs(u - 37));
    const grille =
        cell % 4 === 2 && Math.abs(u - 64) < 36 && Math.abs(v - 63) < 22,
      sx = Math.abs(u - 63.5) - 43,
      sy = Math.abs(v - 63.5) - 43,
      socket = Math.sqrt(sx * sx + sy * sy),
      groove = Math.max(
        clip(1 - seam / 2.25),
        clip(3.15 - socket),
        grille && v % 7 < 4 ? 1 : 0,
      ),
      sunken = access && port < 0 ? 1 : 0;
    // Two clean cabin liners: a narrow recessed edge with countersunk fixings.
    const tx = Math.abs(u - 63.5) - 40,
      ty = Math.abs(v - 63.5) - 27,
      latch = cell === 15 && u >= 21 && u < 26 && Math.abs(v - 64) < 9,
      recess = Math.max(
        clip(1.78 - Math.sqrt(tx * tx + ty * ty)) * 0.82,
        clip(1.12 - Math.abs(octagon(u, v, 63.5, 63.5, 45, 32, 6))) * 0.34,
        latch ? 0.76 : 0,
      );
    height[i] = liner
      ? 0.66 - recess * 0.23 + dust * 0.003
      : 0.67 -
        0.54 * groove -
        0.12 * sunken +
        0.011 * dust +
        0.135 * (socket < 1.7 ? 1 : 0);
    // Scuffed paint and distinct batches of warm and cool replacement panels.
    const wear =
      Math.min(Math.abs(seam - 3), Math.abs(socket - 3)) < 1.5 &&
      dust + wash[i] * 0.4 > 0.05
        ? 1
        : 0;
    let paint: readonly number[], shade: number, rough: number, metal: number;
    if (liner) {
      const ceramic = 0.82 + wash[i] * 0.018 + dust * 0.014 - recess * 0.4;
      paint =
        latch && Math.abs(v - 64) < 5 && u >= 23
          ? [0.74, 0.66, 0.52]
          : [ceramic * 0.96, ceramic * 0.97, ceramic];
      shade = 1 - 0.52 * recess;
      rough = 0.59 + wash[i] * 0.025;
      metal = 0.09 + 0.42 * recess;
    } else {
      const tone =
        0.91 -
        ((cell * 7) % 13) * 0.022 +
        wash[i] * 0.029 +
        dust * 0.023 +
        wear * 0.34 -
        groove * 0.42 -
        (grille ? 0.13 : 0) -
        sunken * 0.16;
      paint =
        v > 102 &&
        v < 109 &&
        u > 38 &&
        u < 77 &&
        (u + v) % 9 < 6 &&
        cell % 4 === 0
          ? [1, 0.46, 0.09]
          : [
              tone,
              tone * (1 - 0.04 * (cell % 3)),
              tone * (0.95 + 0.04 * (cell % 4)),
            ];
      shade = 1 - groove * 0.65 - clip(1 - seam / 5) * 0.21;
      rough =
        0.49 + wash[i] * 0.047 + dust * 0.038 + groove * 0.24 - wear * 0.24;
      metal = 0.18 + wear * 0.66 + groove * 0.23;
    }
    const at = i * 4;
    for (let c = 0; c < 3; c++) out[at + c] = byte(paint[c]);
    out[at + 3] = out[CELLS * 4 + at + 3] = 255;
    out[CELLS * 4 + at] = byte(shade);
    out[CELLS * 4 + at + 1] = byte(rough);
    out[CELLS * 4 + at + 2] = byte(metal);
  }
  for (let i = 0; i < CELLS; i++) {
    const x = i % SIZE,
      y = (i - x) / SIZE,
      slope = (n: number, step: number) =>
        n === 0
          ? height[i + step] - height[i]
          : n === SIZE - 1
            ? height[i] - height[i - step]
            : (height[i + step] - height[i - step]) / 2,
      nx = -slope(x, 1) * 3,
      ny = -slope(y, SIZE) * 3,
      length = Math.sqrt(nx * nx + ny * ny + 1),
      at = CELLS * 8 + i * 4;
    out[at] = byte(0.5 + (0.5 * nx) / length);
    out[at + 1] = byte(0.5 + (0.5 * ny) / length);
    out[at + 2] = byte(0.5 + 0.5 / length);
    out[at + 3] = byte(height[i]);
  }
  return out;
}
