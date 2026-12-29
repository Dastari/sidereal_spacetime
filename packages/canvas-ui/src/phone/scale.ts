/** World controls use the player's separate touch-size setting. */
export function pageScale(requested: number, reading: boolean) {
  return reading ? Math.max(1, requested) : 1;
}
