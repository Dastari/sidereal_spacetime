type Point = { x: number; y: number };
// Fly to a point on the near side of the range, never through its centre.
export function sentinelApproach(
  ship: Point,
  beacon: { beaconX: number; beaconY: number },
) {
  const dx = ship.x - beacon.beaconX,
    dy = ship.y - beacon.beaconY,
    length = Math.hypot(dx, dy);
  if (!Number.isFinite(length)) return;
  return {
    x: beacon.beaconX + 140 * (length ? dx / length : 1),
    y: beacon.beaconY + 140 * (length ? dy / length : 0),
  };
}
