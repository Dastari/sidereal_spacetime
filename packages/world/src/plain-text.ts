/** A name or a line somebody typed, as others see it: single spaces, and no signs that do not show
 * or that turn the direction of the text around. */
export const clean = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
