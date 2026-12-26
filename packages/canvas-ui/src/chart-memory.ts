/**
 * What the map shows from memory: areas to search now, last known contacts later. It stays as it was
 * learned, says how old it is, and fades with that. Never in the list of live marks. Both kinds ask here,
 * so that memory looks the same everywhere.
 */
export interface Remembered {
  /** Since it was learned, in seconds. */
  readonly ageS: number;
}
/** "2 h ago", from seconds. */
export const ago = (s: number) =>
  s < 90
    ? "just now"
    : s < 5400
      ? `${Math.round(s / 60)} min ago`
      : s < 86_400
        ? `${Math.round(s / 3600)} h ago`
        : s < 172_800
          ? "yesterday"
          : `${Math.floor(s / 86_400)} days ago`;
/** After this long it is as pale as it gets, and still easy to read. */
const PALE_S = 24 * 3600,
  PALEST = 0.6;
export const memoryLook = ({ ageS }: Remembered) => ({
  age: ago(ageS),
  /** For `globalAlpha`. */
  alpha: 1 - (1 - PALEST) * Math.min(1, Math.max(0, ageS) / PALE_S),
});
