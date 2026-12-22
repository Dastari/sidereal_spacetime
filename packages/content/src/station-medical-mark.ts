/**
 * The medical mark of the game: a small diamond held above a wide open V.
 * Approved by the owner on 2026-12-23 in place of every cross and plus. Do not
 * redraw, stretch or turn it. Half its width is 1, y goes up.
 */
export const MEDICAL_MARK: readonly (readonly [number, number][])[] = [
  [
    [-1, 0.2],
    [0, -0.9],
    [1, 0.2],
    [0.48, 0.2],
    [0, -0.33],
    [-0.48, 0.2],
  ],
  [
    [0, 0.08],
    [0.42, 0.5],
    [0, 0.92],
    [-0.42, 0.5],
  ],
];
/** Lit, or printed on a dark ground. */
export const MEDICAL_MINT = "#2ff0a4";
/** Printed on a light ground. */
export const MEDICAL_TEAL = "#1c7f72";
/** Width of the mark on a square tile; leaves over a quarter of it clear. */
export const MEDICAL_MARK_SHARE = 0.62;
/** In plan data this letter stands for the mark. It is never drawn itself. */
export const MEDICAL_LETTER = "+";
export const isMedicalLetter = (letter: string) => letter === MEDICAL_LETTER;
