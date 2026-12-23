/** What shut doors and walls leave of a sound (#494). `shut` counts what is in
 * the way: 0 nothing, 1 a shut door, about 2 a wall, `Infinity` empty space. A
 * door half way counts as a half, so a sound opens up with it. */
export function muffled(shut = 0) {
  const s = Number.isNaN(shut) ? 0 : Math.max(0, shut);
  return {
    gain: 0.38 ** s,
    /** Low-pass corner in Hz: metal holds back the high notes first. */
    cutoff: Math.max(260, 18000 * 0.042 ** s),
  };
}
/** Too little in the way to hear. */
export const CLEAR = 0.03;
