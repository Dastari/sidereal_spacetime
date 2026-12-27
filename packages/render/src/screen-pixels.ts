/** Pixels the interface gets for one of the page: all the screen has, up to three. */
export const screenPixels = (pixelRatio = 1) =>
  Math.min(3, Math.max(1, pixelRatio || 1));
