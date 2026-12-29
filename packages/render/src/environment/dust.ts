import { TRANSIT_SPEED } from "@sidereal/sim/supercruise";
/** Presentation response to replicated velocity, never a warp/control grant. */
export function dustMotion(vx: number, vy: number, reducedMotion: boolean) {
  const speed =
    Number.isFinite(vx) && Number.isFinite(vy) ? Math.hypot(vx, vy) : 0;
  // Ease into visible trails just above 80 m/s, then leave headroom for
  // cruise. Both curves flatten at their endpoints to avoid jumps in length.
  const exposure = reducedMotion ? 0 : Math.max(0, Math.min(3000, speed) - 80);
  const onset = Math.min(1, exposure / 120);
  const shortTrail = onset * onset * (3 - 2 * onset);
  const fast = Math.log1p(exposure / 450) / Math.log1p(2920 / 450);
  const warpBlend = fast * fast * (3 - 2 * fast);
  const streakRatio = 1 + shortTrail * 10 + warpBlend * 43;
  return {
    speed,
    length: 0.16 * streakRatio,
    streakRatio,
    warpBlend,
    intensity: 0.8 + shortTrail * 0.12 + warpBlend * 0.45,
    heading: speed > 0 ? Math.atan2(vx, -vy) : 0,
  };
}
export const DUST_SIDE = 24;
export const DUST_COUNT = DUST_SIDE * DUST_SIDE;
/** A complete rectangular cell field adapts to portrait/ultrawide viewports.
 * Spacing is snapped to a world LOD, not continuously stretched with the camera. */
export function dustLayout(
  halfExtent: number,
  aspect: number,
  budget = DUST_COUNT,
) {
  const half = Number.isFinite(halfExtent) ? Math.max(1, halfExtent) : 55;
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const count = Math.max(16, Math.min(DUST_COUNT, Math.floor(budget)));
  // Allow half a cell of anchor travel and a full cell for the longest
  // flight streak at each edge. Fit the densest complete rectangle after
  // that margin, including on screens wider than 4:1.
  let columns = 4,
    rows = 4,
    required = Infinity;
  for (let c = 4; c <= count / 4; c++) {
    const r = Math.floor(count / c);
    const step = Math.max((half * ratio * 2) / (c - 3), (half * 2) / (r - 3));
    if (step < required || (step === required && c * r > columns * rows)) {
      required = step;
      columns = c;
      rows = r;
    }
  }
  const spacing = Math.max(1, 2 ** (Math.ceil(Math.log2(required) * 2) / 2));
  return { spacing, columns, rows, count: columns * rows };
}

type DustVector = { x: number; y: number; z: number };
/** World-horizontal depth strata. Heights are fixed within quantized world
 * bands, not translated with camera XY. Perspective creates the speed ratios. */
export function dustDepthLayers(
  camera: DustVector,
  target: DustVector,
  fov: number,
  aspect: number,
  behindDeck = false,
) {
  const delta = {
    x: target.x - camera.x,
    y: target.y - camera.y,
    z: target.z - camera.z,
  };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  if (!Number.isFinite(distance) || distance < 1 || delta.y >= -0.1) return [];
  const forward = {
    x: delta.x / distance,
    y: delta.y / distance,
    z: delta.z / distance,
  };
  const lateral = Math.hypot(forward.x, forward.z);
  const right =
    lateral > 0.0001
      ? { x: -forward.z / lateral, y: 0, z: forward.x / lateral }
      : { x: 1, y: 0, z: 0 };
  const up = {
    x: -right.z * forward.y,
    y: right.z * forward.x - right.x * forward.z,
    z: right.x * forward.y,
  };
  const level = Math.max(8, 2 ** Math.floor(Math.log2(-delta.y)));
  // Keep the volumes fixed to the ship plane as the camera orbits. Each
  // cell picks a depth inside its volume, independently of the other two.
  // Deck cameras can orbit through every azimuth. Keep particles below
  // the cutaway, then bound each slab with actual frustum corner rays.
  const thickness = behindDeck ? [0.32, 0.62, 1.2] : [0.36, 1.24, 3.15];
  const tangent = Math.tan(fov / 2);
  return (behindDeck ? [-0.55, -1.4, -2.7] : [0.64, -1.1, -4.1]).map(
    (depth, index) => {
      const height = depth * level;
      const depthDistance = (height - camera.y) / forward.y;
      const band = level * thickness[index];
      // Bound the whole volume. At a wide FOV a ray through the lower
      // face of the band can land well outside the mid-plane footprint.
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (const sx of [-1, 1])
        for (const sy of [-1, 1]) {
          const ray = {
            x:
              forward.x + right.x * sx * tangent * aspect + up.x * sy * tangent,
            y: forward.y + up.y * sy * tangent,
            z:
              forward.z + right.z * sx * tangent * aspect + up.z * sy * tangent,
          };
          for (const side of [-0.5, 0.5]) {
            const travel =
              (height + side * band - camera.y) / Math.min(-0.05, ray.y);
            const x = camera.x + ray.x * travel,
              z = camera.z + ray.z * travel;
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minZ = Math.min(minZ, z);
            maxZ = Math.max(maxZ, z);
          }
        }
      return {
        height,
        center: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 },
        depthDistance,
        halfX: (maxX - minX) / 2,
        halfZ: (maxZ - minZ) / 2,
        thickness: band,
        // Nearby flight strata magnify grains; keep them small in top-down view.
        // The separate angled/deck background field retains its existing size.
        sizeScale: [1.35, 1, 0.75][index] * (behindDeck ? 0.65 : 0.42),
      };
    },
  );
}
/** Even grids centre on a cell boundary, odd grids on a cell centre. */
export function dustAnchor(origin: number, spacing: number, dimension: number) {
  return Math.floor(origin / spacing + (dimension % 2 === 0 ? 0.5 : 0));
}
export function dustSpacing(halfExtent: number, aspect: number) {
  return dustLayout(halfExtent, aspect).spacing;
}
function cellHash(x: number, y: number, salt: number) {
  let h =
    Math.imul((x % 2147483647) | 0, 73856093) ^
    Math.imul((y % 2147483647) | 0, 19349663) ^
    Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export interface DustCell {
  x: number;
  y: number;
  height: number;
  size: number;
  opacity: number;
  lengthVariation: number;
}
/** Stable seeded world cells at each distance LOD into a caller-owned scratch object. */
export function dustCellToRef(
  index: number,
  originX: number,
  originY: number,
  spacing: number,
  columns: number,
  rows: number,
  volume: number,
  out: DustCell,
): DustCell {
  const offsetX = (index % columns) - Math.floor(columns / 2);
  const offsetY = Math.floor(index / columns) - Math.floor(rows / 2);
  const centerX = dustAnchor(originX, spacing, columns),
    centerY = dustAnchor(originY, spacing, rows);
  const cellX = centerX + offsetX,
    cellY = centerY + offsetY;
  const saltBase = volume * 7;
  out.x =
    (offsetX + cellHash(cellX, cellY, 1 + saltBase)) * spacing -
    (originX - centerX * spacing);
  out.y =
    (offsetY + cellHash(cellX, cellY, 2 + saltBase)) * spacing -
    (originY - centerY * spacing);
  out.height = -12 - cellHash(cellX, cellY, 3 + saltBase) * 42;
  out.size =
    ((0.07 + cellHash(cellX, cellY, 4 + saltBase) * 0.08) * spacing * 2.4) / 8;
  out.opacity = 0.52 + cellHash(cellX, cellY, 6 + saltBase) * 0.48;
  out.lengthVariation = 0.75 + cellHash(cellX, cellY, 5 + saltBase) * 0.4;
  return out;
}
/** Stable seeded world cells at each distance LOD. Only origin subtraction is camera-related. */
export function dustCell(
  index: number,
  originX: number,
  originY: number,
  spacing: number,
  columns = DUST_SIDE,
  rows = DUST_SIDE,
  volume = 0,
): DustCell {
  return dustCellToRef(
    index,
    originX,
    originY,
    spacing,
    columns,
    rows,
    volume,
    {
      x: 0,
      y: 0,
      height: 0,
      size: 0,
      opacity: 0,
      lengthVariation: 0,
    },
  );
}

/** A field translation is kilometres per packet. Keep grain travel continuous at
 * render cadence while using field strength, not optical drift, to stretch it.
 * The grains keep their place when the field ends, so they do not jump. */
export function createTransitDust() {
  let eye: { x: number; y: number } | undefined,
    shiftX = 0,
    shiftY = 0;
  return <
    T extends {
      x: number;
      y: number;
      transitSpeed?: number;
      heading?: number;
      dt: number;
      reducedMotion: boolean;
    },
  >(
    input: T,
  ) => {
    const { transitSpeed: speed, heading = 0 } = input,
      ux = -Math.sin(heading),
      uy = Math.cos(heading);
    if (speed === undefined || speed <= 200) {
      const at = { x: input.x + shiftX, y: input.y + shiftY };
      eye = undefined;
      return speed === undefined || input.reducedMotion
        ? { ...input, ...at }
        : { ...input, ...at, vx: ux * speed, vy: uy * speed };
    }
    eye ??= { x: input.x + shiftX, y: input.y + shiftY };
    // From the true 200 m/s of ordinary cruise to a pace the eye can follow.
    const drift = input.reducedMotion
      ? 0
      : (52 + (148 * 200) / speed) * Math.min(0.1, input.dt);
    eye.x += ux * drift;
    eye.y += uy * drift;
    shiftX = eye.x - input.x;
    shiftY = eye.y - input.y;
    const stretch = input.reducedMotion
      ? 0
      : 200 +
        2800 * Math.sqrt(Math.max(0, (speed - 200) / (TRANSIT_SPEED - 200)));
    return { ...input, ...eye, vx: ux * stretch, vy: uy * stretch };
  };
}
