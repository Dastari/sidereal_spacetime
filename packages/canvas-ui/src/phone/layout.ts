/** Measure the viewport in CSS pixels. Neither display scaling nor a recently
 * used controller should switch a player's layout. */
export function phoneSize(width: number, height: number) {
  return Math.min(width, height) < 600 || Math.max(width, height) < 960;
}
