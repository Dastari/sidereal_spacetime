export type Rect = { x: number; y: number; w: number; h: number };
export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const contains = (r: Rect, x: number, y: number) =>
  x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
/** Equal flexible tracks, with gaps inside the available rectangle. */
export function grid(r: Rect, columns: number, count: number, gap = 8): Rect[] {
  if (columns < 1 || count < 1) return [];
  const rows = Math.ceil(count / columns),
    w = Math.max(0, (r.w - gap * (columns - 1)) / columns),
    h = Math.max(0, (r.h - gap * (rows - 1)) / rows);
  return Array.from({ length: count }, (_, i) => ({
    x: r.x + (i % columns) * (w + gap),
    y: r.y + Math.floor(i / columns) * (h + gap),
    w,
    h,
  }));
}
export function flex(
  r: Rect,
  weights: readonly number[],
  gap = 8,
  vertical = false,
): Rect[] {
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  const available = Math.max(
    0,
    (vertical ? r.h : r.w) - gap * (weights.length - 1),
  );
  let cursor = vertical ? r.y : r.x;
  return weights.map((weight) => {
    const size = total ? (available * Math.max(0, weight)) / total : 0;
    const next = vertical
      ? { ...r, y: cursor, h: size }
      : { ...r, x: cursor, w: size };
    cursor += size + gap;
    return next;
  });
}
/** Held direction actions and the stick, as -1 to 1. A key beats the stick. */
export function steeringOf(
  held: ReadonlySet<string>,
  stick: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
) {
  const down = (id: string) => Number(held.has(id));
  return {
    across: down("right") - down("left") || stick.x,
    // A stick reads down as positive.
    ahead: down("forward") - down("back") || 0 - stick.y,
  };
}
export function gameplayIntent(
  keys: ReadonlySet<string>,
  seated: boolean,
  interior: boolean,
  blocked: boolean,
  stick: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
) {
  const { across, ahead } = blocked
    ? { across: 0, ahead: 0 }
    : steeringOf(keys, stick);
  const vertical = ahead;
  const horizontal = across;
  return {
    sprint:
      !blocked &&
      !seated &&
      interior &&
      (horizontal !== 0 || vertical !== 0) &&
      keys.has("sprint"),
    throttle: seated ? vertical : 0,
    turn: seated && horizontal ? -horizontal : 0,
    horizontal: !seated && interior ? horizontal : 0,
    vertical: !seated && interior ? vertical : 0,
  };
}

/** Convert simulation heading/bearing degrees (0° = +Y north, +CCW toward -X west)
 * to compass degrees (0° = north, 90° = east, 180° = south, 270° = west). */
export function compassDegrees(degrees: number): number {
  const wrapped = ((degrees % 360) + 360) % 360;
  return (360 - wrapped) % 360;
}

/** World +Y is heading zero; positive angles turn toward -X, matching sim thrust.
 * Returns compass `bearing` (clockwise from north) and simulation `turn` (positive port). */
export function destinationBearing(
  x: number,
  y: number,
  heading: number,
  targetX: number,
  targetY: number,
) {
  const dx = targetX - x,
    dy = targetY - y;
  const distance = Math.hypot(dx, dy);
  const simBearing =
    distance < 0.001
      ? heading
      : ((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 360;
  const bearing = compassDegrees(simBearing);
  const turn = ((simBearing - heading + 540) % 360) - 180;
  return { distance, bearing, turn };
}
